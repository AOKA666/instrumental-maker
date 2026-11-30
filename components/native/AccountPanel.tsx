"use client";

import { useEffect, useState } from "react";
import { format, type UiStrings } from "@/lib/ui-strings";

type PlanInfo = {
  tier?: string;
  id?: string;
  remaining?: number;
  entitlement?: { cloud_per_month?: number; cloud_splits?: number; max_file_minutes?: number };
  resets_at?: string;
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
        const me = await fetch("/api/auth/me");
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
          const pp = await fetch("/api/pay/plan");
          if (pp.ok) {
            const pd = (await pp.json().catch(() => null)) as
              | { plans?: PlanInfo[]; plan?: PlanInfo }
              | null;
            const raw = Array.isArray(pd?.plans) ? pd.plans[0] : pd?.plan ?? null;
            if (alive) setPlan(raw);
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
      await fetch("/api/auth/logout", { method: "POST" });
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
    return (
      <div className="account-panel" data-account-state="unavailable">
        <p>{s.notConnected}</p>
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
      <a className="btn btn-secondary" href="/api/pay/portal">
        {s.manageBilling}
      </a>
      <button type="button" className="quiet-link" onClick={signOut}>
        {strings.signOut}
      </button>
    </div>
  );
}
