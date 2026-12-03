// The site's front-end event pipeline (.shipsite/plan/owner-accounts.md,
// Analytics): every event goes three ways — it is queued on
// window.__shipsiteEvents so QA and the owner can read what fired, forwarded to
// any analytics/ad platform whose tag is actually loaded (none today:
// analyticsTags is null), and sent to the site's own Worker
// (POST /api/_site/events), which keeps it in D1 for 90 days.
// Props carry short facts about the action (a format, a stem count) — never
// file contents, emails or free-form text.

export type EventProps = Record<string, string | number | boolean>;

type QueuedEvent = { name: string; path: string; at: string; props?: EventProps };

declare global {
  interface Window {
    __shipsiteEvents?: QueuedEvent[];
  }
}

const EVENT_NAME = /^[a-z][a-z0-9_]{1,39}$/;

type PlatformWindow = {
  __shipsiteEvents?: QueuedEvent[];
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  plausible?: (name: string, options: { props: EventProps }) => void;
  clarity?: (...args: unknown[]) => void;
};

function platformsLoaded(w: PlatformWindow): boolean {
  return (
    typeof w.gtag === "function" ||
    typeof w.plausible === "function" ||
    typeof w.clarity === "function" ||
    Array.isArray(w.dataLayer)
  );
}

function queue(name: string, path: string, props: EventProps): void {
  if (typeof window === "undefined") return;
  const w = window as PlatformWindow;
  const list = w.__shipsiteEvents ?? (w.__shipsiteEvents = []);
  list.push({ name, path, at: new Date().toISOString(), props });
  if (list.length > 200) list.splice(0, list.length - 200);
}

function forwardToPlatforms(name: string, props: EventProps): void {
  if (typeof window === "undefined") return;
  const w = window as PlatformWindow;
  if (!platformsLoaded(w)) return;
  try {
    if (typeof w.gtag === "function") w.gtag("event", name, props);
    if (typeof w.plausible === "function") w.plausible(name, { props });
    if (typeof w.clarity === "function") w.clarity("event", name);
    w.dataLayer?.push({ event: name, ...props });
  } catch {
    // a platform tag must never break the page
  }
}

/** Fire one site event (name is snake_case, e.g. task_start, export). */
export function track(name: string, props: EventProps = {}): void {
  if (typeof window === "undefined" || !EVENT_NAME.test(name)) return;
  const path = window.location.pathname;
  queue(name, path, props);
  forwardToPlatforms(name, props);
  const body = JSON.stringify({ name, path, props });
  try {
    const queued = typeof navigator.sendBeacon === "function" &&
      navigator.sendBeacon("/api/_site/events", new Blob([body], { type: "application/json" }));
    if (!queued) {
      void fetch("/api/_site/events", {
        method: "POST",
        body,
        keepalive: true,
        headers: { "content-type": "application/json" },
      }).then((response) => response.body?.cancel()).catch(() => {
        // Analytics must never interrupt a split or a download.
      });
    }
  } catch {
    // the queue above keeps the event even when the send fails
  }
}

let pageViewDone = false;

/**
 * Fire the page_view event: once per document load, with entrance:true on the
 * first view of the tab or an external referrer. The returning flag is only
 * written when analytics may actually run (a platform tag is loaded) — this
 * site loads none, so no local first-visit date is stored.
 */
export function trackPageView(): void {
  if (typeof window === "undefined" || pageViewDone) return;
  pageViewDone = true;
  const w = window as PlatformWindow;
  const mayStore = platformsLoaded(w);
  const firstViewOfTab = window.sessionStorage.getItem("shipsite_page_viewed") === null;
  window.sessionStorage.setItem("shipsite_page_viewed", "1");
  let externalReferrer = false;
  try {
    const referrer = document.referrer ? new URL(document.referrer) : null;
    externalReferrer = Boolean(referrer && referrer.host && referrer.host !== window.location.host);
  } catch {
    externalReferrer = false;
  }
  const props: EventProps = {};
  if (firstViewOfTab || externalReferrer) props.entrance = true;
  if (mayStore) {
    let returning = false;
    const first = window.localStorage.getItem("shipsite_first_visit");
    if (first) {
      const parsed = Date.parse(first);
      returning = Number.isNaN(parsed) || new Date(parsed).toDateString() !== new Date().toDateString();
    } else {
      window.localStorage.setItem("shipsite_first_visit", new Date().toISOString());
    }
    props.returning = returning;
  }
  track("page_view", props);
}
