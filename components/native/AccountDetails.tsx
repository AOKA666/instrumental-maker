"use client";

import { useEffect, useState } from "react";
import { useAccount } from "@/components/AccountArea";

type OrderRow = {
  id: string | null;
  plan: string | null;
  tier: string | null;
  billing_period: string | null;
  amount_usd: number | null;
  currency: string;
  status: string | null;
  paid_at: string | null;
};

type PlanDetails = {
  tier: string;
  billing_period: string | null;
  subscription_status: string;
  current_period_end: string | null;
  resets_at: string | null;
  limits: { cloud_runs_limit: number; cloud_runs_remaining: number; max_file_minutes: number; max_batch_files: number };
  orders: OrderRow[];
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric" });
}

function tierLabel(tier: string): string {
  if (tier === "fast") return "Maker";
  if (tier === "studio") return "Studio";
  return "Free";
}

export default function AccountDetails() {
  const account = useAccount();
  const [authError, setAuthError] = useState(false);
  const [details, setDetails] = useState<PlanDetails | null>(null);

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("error") === "sign_in_failed") setAuthError(true);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (account.status !== "signed-in") {
      setDetails(null);
      return;
    }
    let active = true;
    fetch("/api/pay/plan", { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.limits) {
          setDetails({
            tier: String(data.tier ?? account.plan ?? "free"),
            billing_period: data.billing_period ?? null,
            subscription_status: String(data.subscription_status ?? "free"),
            current_period_end: data.current_period_end ?? null,
            resets_at: data.resets_at ?? null,
            limits: data.limits,
            orders: Array.isArray(data.orders) ? data.orders : [],
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [account]);

  return (
    <>
      {authError ? (
        <p className="st-error" role="alert">
          Google sign-in did not complete. Try signing in again, or keep using the free on-device splitter without an account.
        </p>
      ) : null}
      {account.status === "signed-in" && details ? (
        <div className="account-summary" data-account-details>
          <dl className="account-kv">
            <div>
              <dt>Current plan</dt>
              <dd>
                {tierLabel(details.tier)}
                {details.billing_period ? ` (${details.billing_period})` : ""}
                {details.subscription_status === "canceled" ? " · cancels at period end" : ""}
              </dd>
            </div>
            <div>
              <dt>Cloud splits left this month</dt>
              <dd>
                {details.limits.cloud_runs_remaining} / {details.limits.cloud_runs_limit}
                {details.limits.cloud_runs_limit > 0 && details.resets_at
                  ? ` (resets ${formatDate(details.resets_at)})`
                  : ""}
              </dd>
            </div>
            {details.current_period_end ? (
              <div>
                <dt>{details.subscription_status === "canceled" ? "Access until" : "Current period ends"}</dt>
                <dd>{formatDate(details.current_period_end)}</dd>
              </div>
            ) : null}
          </dl>
          {details.orders.length > 0 ? (
            <div className="account-orders">
              <h3>Recent payments</h3>
              <ul>
                {details.orders.map((o, idx) => (
                  <li key={o.id ?? idx}>
                    <span>{formatDate(o.paid_at)}</span> — <strong>{tierLabel(o.tier ?? "free")}</strong>{" "}
                    {o.amount_usd !== null ? `$${o.amount_usd} ${o.currency}` : ""} ({o.status ?? "paid"})
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
