"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { ENTRY_OFFER, FREE_LIMIT, MEASURED_PAID_WAIT_SECONDS } from "@/lib/commerce";

/**
 * The standard paywall moments (PaywallMoments, WaitCompare, LimitCard,
 * OfferCard, BottomSheet): one paid card per tool state, each selling the
 * pricing contract's entry offer. Measurement goes through the funnel
 * delegate in lib/track.ts — the cards only carry the data-shipsite-*
 * attributes; installShipsiteFunnel(track) reports paywall_shown when a card
 * becomes visible and cta_click on its button.
 *
 * Free-first launch stays honest here: the CTA asks the site's own checkout
 * route (POST /api/pay/checkout, exactly the commerce path already wired).
 * While the payment platform is not connected the route answers its
 * plain-language refusal and the card shows that line; nothing in this file
 * changes prices, tiers, entitlements or checkout behaviour.
 */

export type PaywallMoment = "wait" | "limit" | "result";
type CardVariant = "inline" | "sheet";

/**
 * The wait card exists only when both numbers are real: the tool's own live
 * estimate for the running job, and a wait measured on paid runs (none exist
 * yet — payments are still in test). Until then the wait moment renders
 * nothing anywhere, and on the phone it must never open the bottom sheet —
 * an empty sheet would sit over the running job and burn that moment's one
 * session chance.
 */
function waitCardReady(freeSeconds: number | null, paidSeconds: number | null | undefined): boolean {
  return (
    typeof freeSeconds === "number" &&
    Number.isFinite(freeSeconds) &&
    freeSeconds > 0 &&
    typeof paidSeconds === "number" &&
    Number.isFinite(paidSeconds) &&
    paidSeconds > 0
  );
}

/** The entry offer every card carries: one button, one terms line, one comparison line. */
function EntryOfferButton({ moment, variant }: { moment: PaywallMoment; variant: CardVariant }) {
  const [pending, setPending] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const onCta = useCallback(() => {
    if (pending) return;
    setPending(true);
    setNote(null);
    const funnel = (window as unknown as { __shipsiteFunnel?: { ref?: string } }).__shipsiteFunnel;
    const params = new URLSearchParams({
      plan: ENTRY_OFFER.planId,
      offer: ENTRY_OFFER.offerId,
      moment,
      variant,
    });
    if (funnel?.ref) params.set("sfr", funnel.ref);
    // cta_click itself is reported by the funnel delegate (data-shipsite-cta).
    void fetch(`${ENTRY_OFFER.checkoutPath}?${params.toString()}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ plan: ENTRY_OFFER.planId, offer: ENTRY_OFFER.offerId, moment, variant }),
    })
      .then(async (res) => {
        const data = (await res.json().catch(() => null)) as { url?: string; detail?: string } | null;
        if (res.ok && typeof data?.url === "string" && data.url) {
          window.location.assign(data.url); // straight to the checkout
          return; // navigating away — keep the waiting state
        }
        setNote(data?.detail ?? "Checkout isn't open yet — the free tool stays free on your device.");
        setPending(false);
      })
      .catch(() => {
        setNote("Checkout couldn't be reached — the free tool keeps working on your device.");
        setPending(false);
      });
  }, [moment, variant, pending]);

  return (
    <div className="paywall-offer">
      <button
        type="button"
        className="btn btn-primary paywall-cta"
        data-shipsite-cta=""
        data-shipsite-moment={moment}
        data-shipsite-offer={ENTRY_OFFER.offerId}
        data-offer={ENTRY_OFFER.offerId}
        aria-busy={pending || undefined}
        onClick={onCta}
      >
        {pending ? "Opening checkout…" : ENTRY_OFFER.ctaLabel}
      </button>
      <p className="paywall-terms">{ENTRY_OFFER.terms}</p>
      <p className="paywall-compare">{ENTRY_OFFER.compareLine}</p>
      {note ? (
        <p className="paywall-note" role="status">
          {note}
        </p>
      ) : null}
    </div>
  );
}

function CardShell({
  moment,
  variant,
  label,
  wait,
  className,
  children,
}: {
  moment: PaywallMoment;
  variant: CardVariant;
  label: string;
  wait?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      className={className ? `paywall-card ${className}` : "paywall-card"}
      data-shipsite-paywall=""
      data-shipsite-moment={moment}
      data-shipsite-offer={ENTRY_OFFER.offerId}
      data-shipsite-variant={variant}
      aria-label={label}
    >
      {children}
    </section>
  );
}

/** The result/export moment: what Fast really changes, sold beside the download. */
export function OfferCard({ moment = "result", variant = "inline" }: { moment?: PaywallMoment; variant?: CardVariant }) {
  return (
    <CardShell moment={moment} variant={variant} label="Faster splits with Fast" className="paywall-card-result">
      <p className="paywall-title">Keep going in the cloud with Fast</p>
      <ul className="paywall-bullets">
        <li>Cloud fast lane: 60 cloud separations per month, results in seconds</li>
        <li>Files up to 20 minutes</li>
        <li>4-stem splits with full downloads</li>
      </ul>
      <EntryOfferButton moment={moment} variant={variant} />
    </CardShell>
  );
}

/** The free-limit moment: the file is over the free lane's length. */
export function LimitCard({ minutes, variant = "inline" }: { minutes: number; variant?: CardVariant }) {
  return (
    <CardShell moment="limit" variant={variant} label="Free limit reached" className="paywall-card-limit">
      <p className="paywall-title">
        {minutes} min is past the free {FREE_LIMIT.free}-minute limit
      </p>
      <p className="paywall-limits">
        Free: up to {FREE_LIMIT.free} {FREE_LIMIT.unit} · Fast: up to {FREE_LIMIT.paid} {FREE_LIMIT.unit}
      </p>
      <p className="paywall-lead">Your split still runs right here on your device, free and without an account.</p>
      <p className="paywall-workaround">
        Trim it under {FREE_LIMIT.free} minutes and split again for free.
      </p>
      <EntryOfferButton moment="limit" variant={variant} />
    </CardShell>
  );
}

/**
 * The wait moment: the tool's own live estimate for the running job beside
 * the measured paid-run wait. paidSeconds comes only from measured paid runs
 * (lib/commerce.ts) — while either number is unknown this renders nothing,
 * so the running job is never sold with an invented time.
 */
export function WaitCompare({
  freeSeconds,
  paidSeconds = MEASURED_PAID_WAIT_SECONDS,
  variant = "inline",
}: {
  freeSeconds: number | null;
  paidSeconds?: number | null;
  variant?: CardVariant;
}) {
  const [dismissed, setDismissed] = useState(false);
  const free = typeof freeSeconds === "number" && Number.isFinite(freeSeconds) ? Math.round(freeSeconds) : 0;
  const paid = typeof paidSeconds === "number" && Number.isFinite(paidSeconds) ? Math.round(paidSeconds) : 0;
  if (free <= 0 || paid <= 0 || dismissed) return null;
  return (
    <CardShell moment="wait" variant={variant} wait label="A faster lane for this job" className="paywall-card-wait">
      <p className="paywall-title">This split is running on your device — about {free}s to go</p>
      <p className="paywall-lead">In our tests, paid runs of this size finished in about {paid}s.</p>
      <p className="paywall-lead">Your split keeps running here either way.</p>
      <EntryOfferButton moment="wait" variant={variant} />
      <button type="button" className="paywall-dismiss" onClick={() => setDismissed(true)}>
        Not now
      </button>
    </CardShell>
  );
}

/**
 * The phone presentation of the same offer: a dismissible bottom sheet that
 * never covers the tool's primary action for long — it closes via its
 * button, Esc, the backdrop or the browser's back button, traps focus while
 * open and returns focus where it came from.
 */
export function BottomSheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    if (panel) panel.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusables = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === panelRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || active === panelRef.current)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      restoreRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="paywall-sheet">
      <div className="paywall-sheet-backdrop" onClick={onClose} />
      <div
        ref={panelRef}
        className="paywall-sheet-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Paid plan offer"
        tabIndex={-1}
      >
        <button type="button" className="paywall-sheet-close" onClick={onClose}>
          Close
        </button>
        {children}
      </div>
    </div>
  );
}

/**
 * The orchestrator: exactly one paid choice per tool state and viewport.
 * Desktop (>640px) keeps the inline card; phone (≤640px) presents the same
 * single offer as a bottom sheet, once per moment per session — after it is
 * closed (or already seen) that moment renders no other paid card, so a
 * visitor never sees two offers for one state.
 */
export function PaywallMoments({
  moment,
  freeSeconds = null,
  paidSeconds = MEASURED_PAID_WAIT_SECONDS,
  limitMinutes = null,
}: {
  moment: PaywallMoment | null;
  freeSeconds?: number | null;
  paidSeconds?: number | null;
  limitMinutes?: number | null;
}) {
  const [phone, setPhone] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const pushedRef = useRef(false);

  useEffect(() => {
    const query = window.matchMedia("(max-width: 640px)");
    const apply = () => setPhone(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);

  // The wait moment needs both measured numbers before anything may show or
  // open; every other moment is always ready.
  const ready = moment === "wait" ? waitCardReady(freeSeconds, paidSeconds) : true;

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    if (pushedRef.current) {
      pushedRef.current = false;
      try {
        window.history.back();
      } catch {
        // history unavailable — the sheet is already closed above
      }
    }
  }, []);

  // One sheet per moment per session; the flag is the only thing kept. A
  // moment whose card has nothing to say yet (the wait, while either time is
  // unknown) never opens it either.
  useEffect(() => {
    if (moment === null || !phone || !ready) {
      setSheetOpen(false);
      return;
    }
    const key = `shipsite_paywall_sheet_${moment}`;
    let seen = true;
    try {
      seen = window.sessionStorage.getItem(key) === "1";
    } catch {
      seen = true;
    }
    if (seen) return;
    try {
      window.sessionStorage.setItem(key, "1");
    } catch {
      // storage unavailable — the sheet still shows this once
    }
    try {
      window.history.pushState({ shipsitePaywallSheet: moment }, "");
      pushedRef.current = true;
    } catch {
      pushedRef.current = false;
    }
    setSheetOpen(true);
  }, [moment, phone, ready]);

  // The browser's back button closes the sheet instead of leaving the page.
  useEffect(() => {
    if (!sheetOpen) return;
    const onPop = () => {
      pushedRef.current = false;
      setSheetOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [sheetOpen]);

  let card: ReactNode = null;
  if (moment === "wait") {
    // Only a real card is a card: while either number is unknown this stays
    // null (desktop slot and phone sheet alike).
    if (ready) {
      card = <WaitCompare freeSeconds={freeSeconds} paidSeconds={paidSeconds} variant={phone ? "sheet" : "inline"} />;
    }
  } else if (moment === "limit" && limitMinutes != null) {
    card = <LimitCard minutes={limitMinutes} variant={phone ? "sheet" : "inline"} />;
  } else if (moment === "result") {
    card = <OfferCard moment="result" variant={phone ? "sheet" : "inline"} />;
  }
  if (!card) return null;
  if (phone) {
    return (
      <BottomSheet open={sheetOpen} onClose={closeSheet}>
        {card}
      </BottomSheet>
    );
  }
  return <div className="paywall-slot">{card}</div>;
}
