// The plan a visitor pressed and left before paying, kept in the visitor's own
// browser. Nothing here is sent anywhere by itself, there is no email and no
// timer: a return visit reads the record, shows that same plan once, and the
// record is cleared the moment the visitor answers it. That is the whole
// recovery — no countdown, no discount, no second reminder.

export type CheckoutIntent = {
  /** The checkout link's plan slug, e.g. maker-annual. */
  plan: string;
  /** The tier's name the way its card prints it, e.g. Maker. */
  name: string;
  period: "monthly" | "yearly";
  /** The card's price numbers as printed, so the offer returns as it was left. */
  amount: string;
  per: string;
  terms: string;
  cta: string;
  href: string;
  /** When the visitor pressed the button (ISO). */
  at: string;
  /** When the plans page first showed the reminder for this record. */
  shownAt?: string;
};

const KEY = "im.checkout.intent.v1";
const CONSENT_KEY = "im.checkout.recovery-consent.v1";

function store(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The plan this browser pressed and has not finished paying for, if any. */
export function readIntent(): CheckoutIntent | null {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CheckoutIntent>;
    if (!parsed || typeof parsed.plan !== "string" || typeof parsed.href !== "string") return null;
    if (typeof parsed.amount !== "string" || typeof parsed.cta !== "string") return null;
    return {
      plan: parsed.plan,
      name: typeof parsed.name === "string" ? parsed.name : parsed.plan,
      period: parsed.period === "yearly" ? "yearly" : "monthly",
      amount: parsed.amount,
      per: typeof parsed.per === "string" ? parsed.per : "",
      terms: typeof parsed.terms === "string" ? parsed.terms : "",
      cta: parsed.cta,
      href: parsed.href,
      at: typeof parsed.at === "string" ? parsed.at : "",
      shownAt: typeof parsed.shownAt === "string" ? parsed.shownAt : undefined,
    };
  } catch {
    return null;
  }
}

/** Whether the visitor has already answered the checkout reminder prompt ("yes" or "no"). */
export function hasAnsweredRecoveryConsent(): boolean {
  const s = store();
  if (!s) return false;
  try {
    const val = s.getItem(CONSENT_KEY);
    return val === "yes" || val === "no";
  } catch {
    return false;
  }
}

/** Whether this visitor has agreed to one browser-only checkout reminder. */
export function hasRecoveryConsent(): boolean {
  const s = store();
  if (!s) return false;
  try {
    return s.getItem(CONSENT_KEY) === "yes";
  } catch {
    return false;
  }
}

/** Remember the visitor's answer; declining also removes any old reminder. */
export function setRecoveryConsent(consented: boolean): void {
  const s = store();
  if (!s) return;
  try {
    s.setItem(CONSENT_KEY, consented ? "yes" : "no");
    if (!consented) s.removeItem(KEY);
  } catch {
    // Blocked storage simply means no recovery reminder.
  }
}

/** Notes the press only after consent, before the browser leaves for checkout. */
export function saveIntent(intent: Omit<CheckoutIntent, "at" | "shownAt">): void {
  const s = store();
  if (!s || !hasRecoveryConsent()) return;
  try {
    s.setItem(KEY, JSON.stringify({ ...intent, at: new Date().toISOString() }));
  } catch {
    // A full or blocked storage costs the visitor nothing but the reminder.
  }
}

/** Marks the record as shown once, so a reload does not count the step twice. */
export function markIntentShown(intent: CheckoutIntent): void {
  const s = store();
  if (!s) return;
  try {
    s.setItem(KEY, JSON.stringify({ ...intent, shownAt: intent.shownAt ?? new Date().toISOString() }));
  } catch {
    // See saveIntent.
  }
}

/** The visitor answered the reminder, or paid: it never comes back. */
export function clearIntent(): void {
  const s = store();
  if (!s) return;
  try {
    s.removeItem(KEY);
  } catch {
    // See saveIntent.
  }
}
