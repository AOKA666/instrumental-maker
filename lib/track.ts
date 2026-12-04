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

type ShipsiteFunnelState = {
  version: string;
  ref: string;
  events: { name: string; props: Record<string, string>; at: string }[];
};

declare global {
  interface Window {
    __shipsiteEvents?: QueuedEvent[];
    __shipsiteFunnel?: ShipsiteFunnelState;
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
    if (typeof navigator.sendBeacon === "function") {
      navigator.sendBeacon("/api/_site/events", new Blob([body], { type: "application/json" }));
    } else {
      void fetch("/api/_site/events", {
        method: "POST",
        body,
        keepalive: true,
        headers: { "content-type": "application/json" },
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

// --- selling-funnel.v1 (.shipsite/plan/owner-accounts.md) -------------------
// The paid funnel's one delegate, copied from the contract: it reports
// paywall_shown when an element carrying data-shipsite-paywall becomes
// visible and cta_click when an element carrying data-shipsite-cta is
// pressed, each with {moment, offer_id, variant, ref}, and it decorates
// same-origin data-shipsite-cta links with ?sfr=<ref>&offer=…&variant=…
// &moment=… . The ref is 16 random hex characters made per page load and
// kept in memory only. Install it once on the client, beside this helper:
// installShipsiteFunnel(track).
export function installShipsiteFunnel(
  track: (name: string, props?: Record<string, string>) => void,
): ShipsiteFunnelState | null {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  if (window.__shipsiteFunnel) return window.__shipsiteFunnel;
  var MOMENTS = ["wait", "limit", "result", "export", "return", "page"];
  var TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;
  var VARIANT = /^(?:[a-z0-9][a-z0-9_.-]{0,39}|[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7}(?:,[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7})*)$/;
  var ref = Array.from(crypto.getRandomValues(new Uint8Array(8)), function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  var state: ShipsiteFunnelState = { version: "selling-funnel.v1", ref: ref, events: [] };
  window.__shipsiteFunnel = state;
  function own(el: Element): Record<string, string> {
    var out: Record<string, string> = {};
    var moment = el.getAttribute("data-shipsite-moment");
    if (moment && MOMENTS.indexOf(moment) >= 0) out.moment = moment;
    var offer = el.getAttribute("data-shipsite-offer");
    if (offer && TAG.test(offer)) out.offer_id = offer;
    var variant = el.getAttribute("data-shipsite-variant");
    if (variant && variant.length <= 80 && VARIANT.test(variant)) out.variant = variant;
    return out;
  }
  function tagsOf(el: Element): Record<string, string> {
    var out = own(el);
    var wall = el.closest("[data-shipsite-paywall]");
    if (wall && wall !== el) { var w = own(wall); for (var key in w) if (!(key in out)) out[key] = w[key]; }
    return out;
  }
  function report(name: string, props: Record<string, string>): void {
    var body = Object.assign({}, props, { ref: ref });
    state.events.push({ name: name, props: body, at: new Date().toISOString() });
    try { track(name, body); } catch (e) {}
  }
  function decorate(a: Element | null): void {
    if (!a || !a.getAttribute || !a.getAttribute("href")) return;
    try {
      var url = new URL(a.getAttribute("href") as string, location.href);
      if (url.origin !== location.origin) return;
      var t = tagsOf(a);
      url.searchParams.set("sfr", ref);
      if (t.offer_id) url.searchParams.set("offer", t.offer_id);
      if (t.variant) url.searchParams.set("variant", t.variant);
      if (t.moment) url.searchParams.set("moment", t.moment);
      var next = url.pathname + url.search + url.hash;
      if (a.getAttribute("href") !== next) a.setAttribute("href", next);
    } catch (e) {}
  }
  function shown(el: Element): boolean {
    if (el.closest("[hidden]") || el.closest('[aria-hidden="true"]')) return false;
    var r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    var s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity || 1) > 0;
  }
  var showing = new WeakSet<Element>();
  function scan(): void {
    document.querySelectorAll("[data-shipsite-paywall]").forEach(function (el) {
      var now = shown(el);
      if (now && !showing.has(el)) { showing.add(el); report("paywall_shown", tagsOf(el)); }
      else if (!now && showing.has(el)) showing.delete(el);
    });
    document.querySelectorAll("a[data-shipsite-cta]").forEach(decorate);
  }
  document.addEventListener("click", function (event) {
    var target = event.target as Element | null;
    var el = target && typeof target.closest === "function" ? target.closest("[data-shipsite-cta]") : null;
    if (!el) return;
    var a = el.closest("a[href]");
    if (a) decorate(a);
    report("cta_click", tagsOf(el));
  }, true);
  var pending = false;
  new MutationObserver(function () {
    if (pending) return;
    pending = true;
    requestAnimationFrame(function () { pending = false; scan(); });
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class", "style", "open", "data-state", "aria-hidden"] });
  scan();
  return state;
}
