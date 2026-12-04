"use client";

import { useState } from "react";
import { goToCheckout, planIdFor, type PlanId, type TierId } from "@/lib/checkout-client";
import { type UiStrings } from "@/lib/ui-strings";
import { track } from "@/lib/track";

/**
 * The in-tool upgrade offer: the paid cloud lane for a visitor who is using the
 * free on-device split. Each button starts the Waffo checkout for its own plan
 * and period; the free split and its downloads never go through here.
 */
export function UpgradeCard({ strings, where }: { strings: UiStrings; where: string }) {
  const p = strings.pages.pricing;
  const [busy, setBusy] = useState<TierId | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function buy(tier: TierId, planId: PlanId) {
    setBusy(tier);
    setError(null);
    track("cta_click", { where, plan: planId });
    const ok = await goToCheckout(planId);
    if (!ok) {
      setBusy(null);
      setError(p.checkoutFailed);
    }
  }

  return (
    <div className="alert upgrade-card" data-upgrade-card={where}>
      <strong>{strings.tool.hurryNote}</strong>
      <div className="upgrade-actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy !== null}
          onClick={() => void buy("fast", planIdFor("fast", "monthly"))}
        >
          {busy === "fast" ? p.startingCheckout : p.startFast}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy !== null}
          onClick={() => void buy("studio", planIdFor("studio", "monthly"))}
        >
          {busy === "studio" ? p.startingCheckout : p.startStudio}
        </button>
      </div>
      {error ? (
        <p className="upgrade-error" role="status">
          {error}
        </p>
      ) : null}
      <a className="quiet-link" href="/pricing/">
        {strings.tool.viewPricing}
      </a>
    </div>
  );
}
