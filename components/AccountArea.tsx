/**
 * The header's right-hand slot: it reads GET /api/pay/plan and, for an active
 * paid plan, shows the allowance and links to the Waffo customer portal
 * (cancel / change card). A visitor without a plan gets the sign-in control
 * (`data-shipsite-google-login`), which starts the site's own Google flow at
 * /api/auth/google/start; the free on-device tool needs no account, so the
 * control is a quiet link rather than a gate.
 */
"use client";

import { useEffect, useState } from "react";
import { format, type UiStrings } from "@/lib/ui-strings";

type Plan = { tier: "free" | "fast" | "studio"; left: number | null; total: number | null };

export function AccountArea({ strings }: { strings: UiStrings }) {
  const a = strings.pages.account;
  const [plan, setPlan] = useState<Plan | null>(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      try {
        const res = await fetch("/api/pay/plan", { cache: "no-store", credentials: "same-origin" });
        const body = await res.json();
        if (stopped) return;
        const tier = body?.tier === "fast" || body?.tier === "studio" ? body.tier : "free";
        const limits = body?.limits ?? {};
        setPlan({
          tier,
          left: typeof limits.cloud_runs_remaining === "number" ? limits.cloud_runs_remaining : null,
          total: typeof limits.cloud_runs_limit === "number" ? limits.cloud_runs_limit : null,
        });
      } catch {
        if (!stopped) setPlan(null);
      }
    };
    void load();
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      stopped = true;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Free visitor (or the plan unknown yet): the header offers the sign-in
  // control only. The free tool needs no account, so this is a quiet link that
  // starts the site's own Google flow, never a gate. Mounted only after the
  // client has hydrated, so the exported HTML carries no dead sign-in link.
  if (!plan || plan.tier === "free") {
    return (
      <div className="account-area account-signed-out">
        <a
          className="quiet-link account-signin"
          href="/api/auth/google/start"
          data-shipsite-google-login
          data-shipsite-hydrated
        >
          {a.signInGoogle}
        </a>
      </div>
    );
  }

  return (
    <div className="account-area" data-shipsite-plan={plan.tier}>
      <span className="account-plan">
        {plan.left !== null && plan.total !== null
          ? format(a.cloudLeft, { left: plan.left, total: plan.total })
          : a.planHeading}
      </span>
      <a className="quiet-link account-manage" href="/pricing/?manage=1">
        {a.manageBilling}
      </a>
    </div>
  );
}
