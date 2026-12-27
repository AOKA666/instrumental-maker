"use client";

// Monthly / yearly switch for the pricing cards. Both sets are in the page's
// HTML (the server renders them); the switch only decides which set shows.

import { useId, useState, type ReactNode } from "react";

export default function BillingToggle({
  monthly,
  yearly,
  monthlyLabel,
  yearlyLabel,
  note,
}: {
  monthly: ReactNode;
  yearly: ReactNode;
  monthlyLabel: string;
  yearlyLabel: string;
  note?: string;
}) {
  // The page opens on the yearly set: the owner asked that a visitor sees the
  // yearly price first, with its per-month number lower than the monthly one.
  const [period, setPeriod] = useState<"monthly" | "yearly">("yearly");
  const id = useId();
  return (
    <div className="plan-switch-wrap">
      <div className="plan-switch" role="group" aria-label={`${monthlyLabel} / ${yearlyLabel}`}>
        <button
          type="button"
          className="plan-switch-btn"
          data-on={period === "yearly" ? "true" : "false"}
          aria-pressed={period === "yearly"}
          aria-controls={`${id}-panels`}
          onClick={() => setPeriod("yearly")}
        >
          {yearlyLabel}
        </button>
        <button
          type="button"
          className="plan-switch-btn"
          data-on={period === "monthly" ? "true" : "false"}
          aria-pressed={period === "monthly"}
          aria-controls={`${id}-panels`}
          onClick={() => setPeriod("monthly")}
        >
          {monthlyLabel}
        </button>
      </div>
      {note && period === "yearly" ? <p className="plan-switch-note">{note}</p> : null}
      <div id={`${id}-panels`} className="plan-panels" data-period={period}>
        <div className="plan-panel" data-period="monthly">
          {monthly}
        </div>
        <div className="plan-panel" data-period="yearly">
          {yearly}
        </div>
      </div>
    </div>
  );
}
