"use client";

// The plans page's account of a press that did not end in a payment: the plan
// the visitor left (offered back once, from their own browser's memory) and the
// word the checkout redirect came back with. No timer, no invented urgency and
// no discount — the offer that returns is exactly the offer they left.

import { useEffect, useState } from "react";
import { track } from "@/lib/shipsite-events";
import {
  clearIntent,
  hasAnsweredRecoveryConsent,
  markIntentShown,
  readIntent,
  setRecoveryConsent,
  type CheckoutIntent,
} from "@/lib/checkout-intent";

type Note = { title: string; body: string; help?: boolean };

const NOTES: Record<string, Note> = {
  success: {
    title: "Payment received.",
    body:
      "The payment platform is activating your plan now; it shows under your account as soon as that lands, and the receipt goes to the email you paid with.",
  },
  cancel: {
    title: "The checkout closed before the payment.",
    body: "Nothing was charged and your plan is still here — press its button again whenever you want to finish.",
  },
  unavailable: {
    title: "The payment page didn't open.",
    body: "Nothing was charged. Try the plan's button again; if it keeps happening, send us a message and we'll take the order from there.",
    help: true,
  },
  unknown_plan: {
    title: "That link didn't name a plan.",
    body: "Pick a plan below and press its button — the press is what opens the checkout.",
  },
  signin_unavailable: {
    title: "Paying needs a Google sign-in, and sign-in isn't reachable right now.",
    body: "Nothing was charged. Send us a message and we'll finish the order with you by hand.",
    help: true,
  },
};

const RETRY_PLANS = new Set(["maker", "maker-annual", "studio", "studio-annual", "fast_monthly", "fast_annual", "studio_monthly", "studio_annual"]);

export default function CheckoutRecovery() {
  const [note, setNote] = useState<Note | null>(null);
  const [retryPlan, setRetryPlan] = useState<string | null>(null);
  const [intent, setIntent] = useState<CheckoutIntent | null>(null);
  const [askConsent, setAskConsent] = useState(false);

  useEffect(() => {
    let code = "";
    let planParam = "";
    try {
      const params = new URLSearchParams(window.location.search);
      code = params.get("checkout") ?? "";
      planParam = (params.get("plan") ?? "").trim();
    } catch {
      code = "";
    }
    if (code === "success") {
      // Paid: the plan they left is no longer something to recover.
      clearIntent();
    } else {
      setAskConsent(!hasAnsweredRecoveryConsent());
      const stored = readIntent();
      if (stored) {
        setIntent(stored);
        if (!stored.shownAt) {
          markIntentShown(stored);
          track("recovery_shown", {
            plan: stored.plan,
            period: stored.period,
            amount: stored.amount,
          });
        }
        // Consume the browser record as it is shown. The current page keeps
        // the offer in state so the visitor can act on it, but a reload or a
        // later return cannot turn this into a repeating reminder.
        clearIntent();
      }
    }
    const found = NOTES[code];
    if (found) {
      setNote(found);
      if (code === "unavailable" && RETRY_PLANS.has(planParam)) {
        setRetryPlan(planParam);
      }
    }
  }, []);

  if (!note && !intent && !askConsent) return null;

  return (
    <div className="checkout-notes">
      {askConsent ? (
        <div className="checkout-note" data-recovery-consent>
          <p className="checkout-note-title">Want one reminder here if you leave checkout?</p>
          <p className="checkout-note-body">
            With your permission, this browser can remember the plan you chose and show it once when you return. No email and no extra discount.
          </p>
          <div className="checkout-note-actions">
            <button
              type="button"
              className="checkout-note-cta"
              onClick={() => {
                setRecoveryConsent(true);
                track("recovery_consent", { choice: "yes" });
                setAskConsent(false);
              }}
            >
              Yes, remember my plan
            </button>
            <button
              type="button"
              className="checkout-note-dismiss"
              onClick={() => {
                setRecoveryConsent(false);
                track("recovery_consent", { choice: "no" });
                setAskConsent(false);
              }}
            >
              No thanks
            </button>
          </div>
        </div>
      ) : null}
      {note ? (
        <div className="checkout-note" role="status">
          <p className="checkout-note-title">{note.title}</p>
          <p className="checkout-note-body">{note.body}</p>
          {note.help ? (
            <div className="checkout-note-actions">
              {retryPlan ? (
                <a className="checkout-note-cta" href={`/api/pay/checkout?plan=${encodeURIComponent(retryPlan)}`}>
                  Try again
                </a>
              ) : null}
              <a className="checkout-note-dismiss" href="/contact/">Send a message</a>
            </div>
          ) : null}
        </div>
      ) : null}

      {intent ? (
        <div className="checkout-note" data-recovery={intent.plan}>
          <p className="checkout-note-title">
            You left {intent.name} {intent.period} before paying
          </p>
          <p className="checkout-note-body">
            {intent.amount} {intent.per} — {intent.terms}. Nothing was charged.
          </p>
          <div className="checkout-note-actions">
            <a
              className="checkout-note-cta"
              href={intent.href}
              data-shipsite-checkout
              data-product={intent.plan}
              onClick={() => {
                track("recovery_resumed", {
                  plan: intent.plan,
                  period: intent.period,
                  amount: intent.amount,
                });
                clearIntent();
              }}
            >
              Continue — {intent.amount} {intent.per}
            </a>
            <button
              type="button"
              className="checkout-note-dismiss"
              onClick={() => {
                track("recovery_dismissed", { plan: intent.plan });
                clearIntent();
                setIntent(null);
              }}
            >
              Not now
            </button>
          </div>
          <p className="checkout-note-fine">
            Kept in this browser only — no email, and this is the one reminder.
          </p>
        </div>
      ) : null}
    </div>
  );
}
