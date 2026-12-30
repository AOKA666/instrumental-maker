"use client";

// A paid plan card's button: an ordinary link to that plan's checkout, so it
// works with or without JavaScript. The one thing script adds is remembering,
// in the visitor's own browser, which plan was pressed — so a return visit can
// put that same plan back in front of them (CheckoutRecovery). The press itself
// is counted on the Worker, at /api/pay/checkout.

import { saveIntent, type CheckoutIntent } from "@/lib/checkout-intent";
import { reportCheckout } from "./native-events";

export default function PlanCta({ intent }: { intent: Omit<CheckoutIntent, "at" | "shownAt"> }) {
  return (
    // One line, never wrapping past the button: a label that cannot fit is
    // clipped with an ellipsis at the button's own edge instead of spilling
    // below it; the price details it might abbreviate stay in the card's
    // terms line above the button.
    <a
      className="plan-cta"
      href={intent.href}
      rel="nofollow"
      data-shipsite-checkout
      data-product={intent.plan}
      style={{
        maxWidth: "100%",
        whiteSpace: "nowrap",
        overflow: "hidden",
        textOverflow: "ellipsis",
      }}
      onClick={() => {
        saveIntent(intent);
        reportCheckout({
          plan_id: intent.plan,
          plan_name: intent.name,
          moment: intent.period === "yearly" ? "yearly" : "monthly",
          amount: intent.amount,
        });
      }}
    >
      {intent.cta}
    </a>
  );
}
