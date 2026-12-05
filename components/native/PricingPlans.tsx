"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { format, type UiStrings } from "@/lib/ui-strings";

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

type PlanState = {
  ready: boolean;
  tier: "free" | "fast" | "studio";
  remaining: number | null;
  total: number | null;
  resetsAt: string | null;
  /** GET /api/pay/plan answered with payment_ready; null while it has not */
  paymentReady: boolean | null;
  /** true when the Worker can open the Waffo customer portal for this visitor */
  portalReady: boolean;
};

/**
 * What the card shows before GET /api/pay/plan has answered, or when it cannot
 * answer at all (a static copy with no Worker: `npm run build` served as plain
 * files). paymentReady stays null, unknown, so the card is the same quiet
 * not-connected line the Worker's own payment_ready:false produces: never a
 * button that would fail, and never an "isn't switched on" claim about a
 * Worker that does sell. Once the Worker answers, its answer decides: one look
 * at GET /api/pay/plan says whether the live Waffo keys are bound, so Fast and
 * Studio draw a real checkout control the moment they are.
 */
const FREE_STATE: PlanState = {
  ready: false,
  tier: "free",
  remaining: null,
  total: null,
  resetsAt: null,
  paymentReady: null,
  portalReady: false,
};

/** Fire one funnel row; a lost event never costs the visitor their checkout. */
function trackEvent(name: string, props: Record<string, unknown>) {
  try {
    void fetch("/api/_site/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, path: "/pricing/", props }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // ignore
  }
}

/**
 * The pricing cards. The billing toggle switches which price block each paid
 * card shows and which of the four Waffo checkout plans its one primary
 * button starts (fast / studio monthly, fast-annual / studio-annual yearly).
 * The visitor's plan comes from GET /api/pay/plan: an active paid plan
 * replaces the buy button with the plan and its remaining cloud allowance
 * plus a way to manage billing; until the Worker answers payment_ready:true
 * (production with the owner's live Waffo keys bound, the preview with its
 * test keys) the card says buying opens soon, never a button that cannot work.
 */
export function PricingPlans({ strings, data }: { strings: UiStrings; data: PlanData }) {
  const [annual, setAnnual] = useState(false);
  const [state, setState] = useState<PlanState>(FREE_STATE);
  const [busyTier, setBusyTier] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const p = strings.pages.pricing;
  const a = strings.pages.account;

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/pay/plan", { cache: "no-store" });
      if (!res.ok) throw new Error(`plan ${res.status}`);
      const body = await res.json();
      if (body?.payment_ready !== true && body?.payment_ready !== false) {
        // A page or error body rather than the Worker's own answer: unknown.
        throw new Error("plan: no payment_ready");
      }
      const limits = body?.limits ?? {};
      setState({
        ready: true,
        tier: body.tier === "fast" || body.tier === "studio" ? body.tier : "free",
        remaining:
          typeof limits.cloud_runs_remaining === "number" ? limits.cloud_runs_remaining : null,
        total: typeof limits.cloud_runs_limit === "number" ? limits.cloud_runs_limit : null,
        resetsAt: typeof body?.resets_at === "string" ? body.resets_at : null,
        paymentReady: body.payment_ready,
        portalReady: body?.portal_ready === true,
      });
    } catch {
      setState({ ...FREE_STATE, ready: true });
    }
  }, []);

  useEffect(() => {
    void load();
    trackEvent("price_view", { page: "pricing", plans: ["fast", "studio"] });
  }, [load]);

  // Waffo sends the buyer back to /pricing/?checkout=success&ref=…: say what
  // happened, then re-read the plan until the webhook has granted it. The first
  // effect run (rendered history state 0) is the page load itself; a later run
  // is the same document re-rendered, and the notice already lives in state.
  const historyState = useRef<unknown>(null);
  useEffect(() => {
    const next = window.history.state as unknown;
    if (Object.is(next, historyState.current)) return;
    historyState.current = next;
    const params = new URLSearchParams(window.location.search);
    const outcome = params.get("checkout");
    if (outcome !== "success" && outcome !== "cancel") return;
    if (outcome === "cancel") {
      setNotice({ kind: "info", text: p.checkoutCancelled });
      return;
    }
    setNotice({ kind: "info", text: p.checkoutConfirming });
    let tries = 0;
    let stopped = false;
    const timer = window.setInterval(async () => {
      tries += 1;
      try {
        const res = await fetch("/api/pay/plan", { cache: "no-store" });
        const body = await res.json();
        if (body?.tier && body.tier !== "free") {
          window.clearInterval(timer);
          stopped = true;
          setNotice(null);
          void load();
        }
      } catch {
        // keep waiting
      }
      if (tries >= 10) window.clearInterval(timer);
    }, 3000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      void stopped;
    };
  }, [load, p.checkoutCancelled, p.checkoutConfirming]);

  async function buy(tier: "fast" | "studio") {
    const planId = `${tier}_${annual ? "annual" : "monthly"}`;
    const payload: Record<string, unknown> = { plan: planId, tier, billing_period: annual ? "annual" : "monthly", where: "pricing" };
    trackEvent("paywall_shown", { where: "pricing", tier, plan: planId });
    setBusyTier(tier);
    setNotice(null);
    trackEvent("cta_click", { plan: planId, tier, where: "pricing" });
    try {
      const res = await fetch("/api/pay/checkout", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      const url = body?.checkout_url;
      if (res.ok && typeof url === "string" && url) {
        window.location.assign(url);
        return;
      }
      setBusyTier(null);
      setNotice({
        kind: "error",
        text:
          body?.error === "payment_not_connected"
            ? typeof body?.detail === "string" &&
              /\bprivate key|merchant id/i.test(body.detail)
              ? p.checkoutPendingKeys
              : p.notConnected
            : typeof body?.detail === "string" && body.detail
              ? body.detail
              : p.checkoutError,
      });
      trackEvent("task_error", { reason: "checkout_failed" });
    } catch {
      setBusyTier(null);
      setNotice({ kind: "error", text: p.checkoutError });
      trackEvent("task_error", { reason: "checkout_failed" });
    }
  }

  async function manage() {
    setBusyTier("manage");
    try {
      const res = await fetch("/api/pay/portal", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const body = await res.json().catch(() => null);
      const url = body?.portal_url ?? body?.url;
      if (res.ok && typeof url === "string" && url) {
        window.location.assign(url);
        return;
      }
      setNotice({ kind: "error", text: typeof body?.detail === "string" ? body.detail : p.checkoutError });
      trackEvent("task_error", { reason: "portal_failed" });
    } catch {
      setNotice({ kind: "error", text: p.checkoutError });
      trackEvent("task_error", { reason: "portal_failed" });
    } finally {
      setBusyTier(null);
    }
  }

  const activeTier = state.ready ? state.tier : "free";

  function cta(tier: "fast" | "studio", label: string) {
    if (activeTier === tier) {
      return (
        <div className="plan-active" data-shipsite-plan={tier}>
          <p className="plan-active-line">
            {state.total !== null && state.remaining !== null
              ? format(a.cloudLeft, { left: state.remaining, total: state.total })
              : a.planHeading}
          </p>
          {state.resetsAt ? (
            <p className="plan-active-sub">
              {format(a.resetsOn, {
                date: new Date(state.resetsAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
              })}
            </p>
          ) : null}
          <button
            type="button"
            className="btn plan-cta plan-manage"
            onClick={() => void manage()}
            disabled={busyTier === "manage"}
          >
            {busyTier === "manage" ? p.working : a.manageBilling}
          </button>
        </div>
      );
    }
    // payment_ready alone decides the card: the Worker's `true` draws a real
    // Waffo checkout control, anything else (its `false`, no answer, no Worker)
    // draws the quiet not-connected line. There is never a button that cannot
    // open checkout. Neither copy claims anything before the Worker has
    // answered: the server-rendered card and the fetching state hold the
    // button's room with the quiet label, and only the Worker's own `false`
    // shows the not-connected line — so a selling copy never flashes "Buying
    // opens soon" while /api/pay/plan is on the wire.
    if (state.paymentReady === null) {
      return (
        <div className="plan-active" role="status" data-plan-state="checking" aria-busy="true">
          <p className="plan-active-line">{p.checkingPayments}</p>
        </div>
      );
    }
    if (state.paymentReady !== true) {
      // Not open: one plain sentence where the button would be, with a way
      // straight to the free tool. Never a dimmed or broken-looking control.
      return (
        <div className="plan-active" data-plan-state="not-connected">
          <p className="plan-active-line">{p.paySoon}</p>
          <a className="quiet-link plan-alt" href="/#tool">
            {p.chooseFree}
          </a>
        </div>
      );
    }
    return (
      <button
        type="button"
        className="btn btn-primary plan-cta"
        onClick={() => void buy(tier)}
        disabled={busyTier !== null || (activeTier !== "free" && activeTier !== tier)}
        aria-busy={busyTier === tier}
        data-shipsite-checkout={`${tier}_${annual ? "annual" : "monthly"}`}
      >
        {busyTier === tier ? p.starting : label}
      </button>
    );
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

      <div className="plan-grid">
        <article className="plan-card">
          <h3 className="plan-name">{data.nameFree}</h3>
          <div className="plan-price">
            <span className="plan-fig">{p.freeFig}</span>
          </div>
          <p className="plan-body">{data.free}</p>
          <a className="quiet-link plan-alt" href="/#tool">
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
          {cta("fast", annual ? p.chooseFastY : p.chooseFast)}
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
          {cta("studio", annual ? p.chooseStudioY : p.chooseStudio)}
        </article>
      </div>

      {notice ? (
        <p
          className={`plan-notice ${notice.kind}`}
          role={notice.kind === "error" ? "alert" : "status"}
          data-plan-notice={notice.kind}
        >
          {notice.text}
        </p>
      ) : null}
    </>
  );
}
