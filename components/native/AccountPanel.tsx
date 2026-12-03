"use client";

import { useEffect, useState } from "react";
import { type UiStrings } from "@/lib/ui-strings";

// The platform's ui-strings module exports no template formatter this run, so
// the {var} substitution for the templates it hands this panel lives here.
function format(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => String(vars[key] ?? ""));
}

// Every account lookup is bounded: the /account/ navigation budget (45 s)
// holds even when a dependency (sign-in provider, payment platform, D1) is
// cold, wedged or unconnected — the panel falls back to a plain message
// instead of spinning forever.
const FETCH_TIMEOUT_MS = 8000;

type PlanEntitlement = { cloud_per_month?: number; cloud_splits?: number; max_file_minutes?: number };
type PlanInfo = {
  tier?: string;
  remaining?: number;
  entitlement?: PlanEntitlement;
  resets_at?: string;
};
type PayPlanResponse = {
  tier?: string;
  entitlement?: PlanEntitlement;
  resets_at?: string;
  limits?: { cloud_runs_remaining?: number };
};
type MeUser = { name?: string | null; email?: string };

type Notice = "sign_in_failed" | "payment_success" | "payment_pending" | null;

const TIER_NAMES: Record<string, string> = { free: "Free", fast: "Fast", studio: "Studio" };

/** The account dashboard panel: sign-in state, plan entitlements, billing. */
export function AccountPanel({ strings }: { strings: UiStrings }) {
  const s = strings.pages.account;
  const [status, setStatus] = useState<"loading" | "signedOut" | "signedIn" | "error">("loading");
  const [name, setName] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [notice, setNotice] = useState<Notice>(null);

  useEffect(() => {
    let alive = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get("error") === "sign_in_failed") setNotice("sign_in_failed");
    else if (params.get("payment") === "success") setNotice("payment_success");
    else if (params.get("payment") === "pending") setNotice("payment_pending");
    (async () => {
      try {
        const me = await fetch("/api/auth/me", { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
        if (!alive) return;
        if (me.status === 401) {
          setStatus("signedOut");
          return;
        }
        if (!me.ok) {
          setStatus("error");
          return;
        }
        const meData = (await me.json().catch(() => null)) as
          | ({ authenticated?: boolean; user?: MeUser })
          | null;
        if (alive && meData?.authenticated === false) {
          setStatus("signedOut");
          return;
        }
        if (alive) {
          setName(meData?.user?.name ?? null);
          setEmail(String(meData?.user?.email ?? ""));
        }
        try {
          const pp = await fetch("/api/pay/plan", { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
          if (pp.ok) {
            const pd = (await pp.json().catch(() => null)) as PayPlanResponse | null;
            if (pd && alive) {
              // GET /api/pay/plan answers the visitor's own tier at the top
              // level, with what is left of this month's cloud allowance.
              setPlan({
                tier: pd.tier,
                entitlement: pd.entitlement,
                resets_at: typeof pd.resets_at === "string" ? pd.resets_at : undefined,
                remaining:
                  typeof pd.limits?.cloud_runs_remaining === "number"
                    ? pd.limits.cloud_runs_remaining
                    : undefined,
              });
            }
          }
        } catch {
          // plan data is display-only; the signed-in state stands without it
        }
        if (alive) setStatus("signedIn");
      } catch {
        if (alive) setStatus("error");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function signOut() {
    try {
      await fetch("/api/auth/logout", { method: "POST", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    } catch {
      // clear the panel regardless of the network result
    }
    setPlan(null);
    setEmail("");
    setName(null);
    setStatus("signedOut");
  }

  if (status === "loading") {
    return (
      <div className="account-panel" data-account-state="loading">
        <p>{s.loading}</p>
      </div>
    );
  }

  const banners =
    notice === "sign_in_failed" ? (
      <p className="notice" role="status">
        {s.signInFailed}
      </p>
    ) : notice === "payment_success" ? (
      <p className="notice" role="status">
        {s.paymentSuccess}
      </p>
    ) : notice === "payment_pending" ? (
      <p className="notice" role="status">
        {s.paymentPending}
      </p>
    ) : null;

  if (status === "signedOut" || status === "error") {
    return (
      <div className="account-panel" data-account-state={status === "error" ? "unavailable" : "signed-out"}>
        {banners}
        <p>{s.signedOutBody}</p>
        <a className="quiet-link" href="/pricing/">
          {s.seePlans}
        </a>
      </div>
    );
  }

  const tier = plan?.tier ?? "free";
  const tierName = TIER_NAMES[tier] ?? tier;
  const total = plan?.entitlement?.cloud_per_month ?? plan?.entitlement?.cloud_splits;
  const remaining = plan?.remaining;
  return (
    <div className="account-panel" data-account-state="signed-in" data-shipsite-plan={tier}>
      {banners}
      <h3>{s.planHeading}</h3>
      {name ? <p className="account-name">{name}</p> : null}
      {email ? <p className="account-email">{email}</p> : null}
      <p className="ent-line">{tierName}</p>
      {typeof remaining === "number" && typeof total === "number" ? (
        <p className="ent-line">{format(s.cloudLeft, { left: remaining, total })}</p>
      ) : null}
      {plan?.resets_at ? <p>{format(s.resetsOn, { date: plan.resets_at.slice(0, 10) })}</p> : null}
      {/* The billing link only exists once a paid tier is actually held. */}
      {tier !== "free" ? (
        <a className="btn btn-secondary" href="/api/pay/portal">
          {s.manageBilling}
        </a>
      ) : null}
      <button type="button" className="quiet-link" onClick={signOut}>
        {strings.signOut}
      </button>
    </div>
  );
}
