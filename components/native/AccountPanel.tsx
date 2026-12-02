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
// cold, wedged or unconnected — the panel falls back to its plain
// nothing-to-sign-in message instead of spinning forever.
const FETCH_TIMEOUT_MS = 8000;

type PlanEntitlement = { cloud_per_month?: number; cloud_splits?: number; max_file_minutes?: number };
type PlanInfo = {
  tier?: string;
  id?: string;
  remaining?: number;
  entitlement?: PlanEntitlement;
  resets_at?: string;
};
type PayPlanResponse = {
  tier?: string;
  plan?: PlanInfo;
  plans?: PlanInfo[];
  entitlement?: PlanEntitlement;
  resets_at?: string;
  limits?: { cloud_runs_remaining?: number };
};

/** The account dashboard panel: sign-in state, plan entitlements, billing. */
export function AccountPanel({ strings }: { strings: UiStrings }) {
  const s = strings.pages.account;
  const [status, setStatus] = useState<"loading" | "signedOut" | "signedIn" | "error">("loading");
  const [email, setEmail] = useState("");
  const [plan, setPlan] = useState<PlanInfo | null>(null);

  useEffect(() => {
    let alive = true;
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
          | { user?: { email?: string }; email?: string }
          | null;
        const user = meData?.user ?? meData;
        if (alive) setEmail(String(user?.email ?? ""));
        try {
          const pp = await fetch("/api/pay/plan", { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
          if (pp.ok) {
            const pd = (await pp.json().catch(() => null)) as PayPlanResponse | null;
            if (pd && alive) {
              // GET /api/pay/plan answers the visitor's own tier at the top
              // level; "plans" carries every tier's limits, not one plan.
              setPlan({
                tier: typeof pd.tier === "string" ? pd.tier : pd.plan?.tier,
                entitlement: pd.entitlement ?? pd.plan?.entitlement,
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
    setStatus("signedOut");
  }

  if (status === "loading") {
    return (
      <div className="account-panel" data-account-state="loading">
        <p>{s.loading}</p>
      </div>
    );
  }
  if (status === "signedOut") {
    return (
      <div className="account-panel" data-account-state="signed-out">
        <p>{s.signedOutBody}</p>
        <p>{s.notConnected}</p>
        <a className="quiet-link" href="/pricing/">{s.seePlans}</a>
      </div>
    );
  }
  if (status === "error") {
    // A timed-out or failed lookup still ends in plain text — never the
    // loading spinner: the signed-out message doubles as the fallback, so the
    // page always tells the visitor there is nothing to sign in to.
    return (
      <div className="account-panel" data-account-state="unavailable">
        <p>{s.signedOutBody}</p>
        <p>{s.notConnected}</p>
        <a className="quiet-link" href="/pricing/">{s.seePlans}</a>
      </div>
    );
  }

  const ent = plan?.entitlement ?? {};
  const total = ent.cloud_per_month ?? ent.cloud_splits;
  const remaining = plan?.remaining;
  return (
    <div className="account-panel" data-account-state="signed-in">
      <h3>{s.planHeading}</h3>
      <p className="ent-line">{plan?.tier ?? plan?.id ?? "—"}</p>
      {email ? <p>{email}</p> : null}
      {typeof remaining === "number" && typeof total === "number" ? (
        <p className="ent-line">{format(s.cloudLeft, { left: remaining, total })}</p>
      ) : null}
      {plan?.resets_at ? <p>{format(s.resetsOn, { date: plan.resets_at })}</p> : null}
      {/* Free-first launch: no /api/pay entry point. The billing link only
          exists once a paid tier is actually held — with sign-in off nobody
          reaches the signed-in state, so no visitor sees this link now. */}
      {plan?.tier && plan.tier !== "free" ? (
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
