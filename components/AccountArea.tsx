/**
 * The header's right-hand slot that lets a visitor manage the plan they
 * bought: it reads GET /api/pay/plan and, for an active paid plan, links to
 * the Waffo customer portal (cancel / change card). It renders nothing for a
 * free visitor and carries no sign-in control: the free on-device path needs
 * no account, and the free-first launch keeps sign-in surfaces off until the
 * platform turns them on.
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

  // Free visitor (or the plan unknown yet): the header keeps quiet, since the
  // free tool needs no account. An active paid plan shows its allowance and a
  // way to manage or cancel it.
  if (!plan || plan.tier === "free") return null;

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
