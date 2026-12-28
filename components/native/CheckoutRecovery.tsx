"use client";

// The plans page's account of a press that did not end in a payment: the plan
// the visitor left (offered back once, from their own browser's memory) and the
// word the checkout redirect came back with. No timer, no invented urgency and
// no discount — the offer that returns is exactly the offer they left.

import { useEffect, useState } from "react";
import { track } from "@/lib/shipsite-events";
import { formatMessage, uiStringsFor } from "@/lib/ui-strings";
import {
  clearIntent,
  hasRecoveryConsent,
  markIntentShown,
  readIntent,
  saveIntent,
  setRecoveryConsent,
  type CheckoutIntent,
} from "@/lib/checkout-intent";
import { reportCheckout } from "./native-events";

type Note = { title: string; body: string; help?: boolean; retry?: boolean };

// A failed checkout's retry: the same checkout link the plan's own card
// carries, labeled with that card's printed offer.
type Retry = { href: string; plan: string; label: string; intent: CheckoutIntent | null };

type RetryPlan = {
  plan: string;
  name: string;
  period: "monthly" | "yearly";
  amount: string;
  per: string;
  terms: string;
  cta: string;
};

const NO_PLANS: RetryPlan[] = [];

const t = uiStringsFor("en");

// The return's own word for what failed: this page's notes say
// unavailable/cancel, the checkout redirect also writes failed/canceled.
const RETRY_ALIASES: Record<string, string> = { failed: "unavailable", canceled: "cancel" };

const PLAN_TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;

const NOTES: Record<string, Note> = {
  success: {
    title: "Payment received.",
    body:
      "The payment platform is activating your plan now; it shows under your account as soon as that lands, and the receipt goes to the email you paid with.",
  },
  cancel: {
    title: "The checkout closed before the payment.",
    body: "Nothing was charged and your plan is still here — press its button again whenever you want to finish.",
    retry: true,
  },
  unavailable: {
    title: "The payment page didn't open.",
    body: "Nothing was charged. Try the plan's button again; if it keeps happening, send us a message and we'll take the order from there.",
    help: true,
    retry: true,
  },
  unknown_plan: {
    title: "That link didn't name a plan.",
    body: "Pick a plan below and press its button — the press is what opens the checkout.",
  },
  signin_unavailable: {
    title: "Paying needs a Google sign-in, and sign-in isn't reachable right now.",
    body: "Nothing was charged. Send us a message and we'll finish the order with you by hand.",
    help: true,
    retry: true,
  },
};

// The retry for a failure that came back to this page: prefer the record of
// the plan this browser left checkout with (its exact link), else the plan
// the return itself names. Never a different offer — the retry re-opens
// that same plan's checkout.
function buildRetry(planSlug: string, code: string, stored: CheckoutIntent | null, plans: RetryPlan[]): Retry | null {
  if (!NOTES[code]?.retry || !PLAN_TAG.test(planSlug)) return null;
  const own = plans.find((plan) => plan.plan === planSlug) ?? null;
  const left = stored && stored.plan === planSlug ? stored : null;
  const href = left?.href ?? `/api/pay/checkout?plan=${encodeURIComponent(planSlug)}`;
  if (own) {
    const intent: CheckoutIntent = {
      plan: own.plan,
      name: own.name,
      period: own.period,
      amount: own.amount,
      per: own.per,
      terms: own.terms,
      cta: own.cta,
      href,
      at: "",
    };
    return { href, plan: own.plan, label: formatMessage(t.checkoutRetryCta, { label: own.cta }), intent };
  }
  return {
    href,
    plan: planSlug,
    label: left?.cta ?? t.checkoutRetryGeneric,
    intent: left ? { ...left, href } : null,
  };
}

export default function CheckoutRecovery({ plans = NO_PLANS }: { plans?: RetryPlan[] }) {
  const [note, setNote] = useState<Note | null>(null);
  const [intent, setIntent] = useState<CheckoutIntent | null>(null);
  const [askConsent, setAskConsent] = useState(false);
  const [retry, setRetry] = useState<Retry | null>(null);

  useEffect(() => {
    let code = "";
    let plan = "";
    try {
      const params = new URLSearchParams(window.location.search);
      // The word the checkout redirect came back with (aliased to this page's
      // note names) and the plan it names, so the failure can be retried here.
      code = RETRY_ALIASES[params.get("checkout") ?? ""] ?? params.get("checkout") ?? "";
      plan = params.get("plan") ?? "";
    } catch {
      code = "";
      plan = "";
    }
    if (code === "success") {
      // Paid: the plan they left is no longer something to recover.
      clearIntent();
    } else {
      setAskConsent(!hasRecoveryConsent());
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
      if (NOTES[code]?.retry) setRetry(buildRetry(plan, code, stored, plans));
    }
    const found = NOTES[code];
    if (found) setNote(found);
  }, [plans]);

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
          {retry && note.retry ? (
            <div className="checkout-note-actions">
              <a
                className="checkout-note-cta"
                href={retry.href}
                data-shipsite-checkout
                data-product={retry.plan}
                onClick={() => {
                  track("recovery_retry", { plan: retry.plan });
                  if (retry.intent) {
                    saveIntent(retry.intent);
                    reportCheckout({
                      plan_id: retry.intent.plan,
                      plan_name: retry.intent.name,
                      moment: retry.intent.period === "yearly" ? "yearly" : "monthly",
                      amount: retry.intent.amount,
                    });
                  }
                }}
              >
                {retry.label}
              </a>
            </div>
          ) : null}
          {note.help ? (
            <p className="checkout-note-body">
              <a href="/contact/">Send a message</a>
            </p>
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
