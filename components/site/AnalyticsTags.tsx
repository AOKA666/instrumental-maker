"use client";

import { useEffect } from "react";

/**
 * The owner's measurement tags, rendered by PageRenderer on the production
 * build only. The component draws nothing: the effect reads the site config's
 * analyticsTags at run time and appends each vendor's tag to document.head, so
 * a tag the owner adds or changes in their settings needs no code change. A
 * preview build and local development load none of them.
 */
export function AnalyticsTags({
  tags,
}: {
  tags?: {
    ga4?: string | null;
    clarity?: string | null;
    cloudflare?: string | null;
    gtm?: string | null;
    plausible?: { src?: string | null; domain?: string | null } | null;
  } | null;
}) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    if (!tags) return;
    const w = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
      plausible?: ((...args: unknown[]) => void) & { q?: unknown[] };
      __cfBeacon?: { token: string };
    };

    function appendScript(src: string, attrs: Record<string, string> = {}) {
      const script = document.createElement("script");
      script.src = src;
      // Active scripts run even when inserted after the document loaded, so
      // each vendor's bootstrap publishes its globals before its tag loads.
      script.async = true;
      for (const [name, value] of Object.entries(attrs)) script.setAttribute(name, value);
      document.head.appendChild(script);
    }

    const ga4 = tags.ga4?.trim();
    if (ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag() {
        // eslint-disable-next-line prefer-rest-params
        w.dataLayer!.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}`);
    }

    const clarity = tags.clarity?.trim();
    if (clarity) {
      if (!w.clarity) {
        const queue: unknown[] = [];
        const stub = ((...args: unknown[]) => {
          queue.push(args);
        }) as ((...args: unknown[]) => void) & { q?: unknown[] };
        stub.q = queue;
        w.clarity = stub;
      }
      appendScript(`https://www.clarity.ms/tag/${encodeURIComponent(clarity)}`);
    }

    const gtm = tags.gtm?.trim();
    if (gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtm)}`);
    }

    const cloudflare = tags.cloudflare?.trim();
    if (cloudflare) {
      w.__cfBeacon = w.__cfBeacon || { token: cloudflare };
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: cloudflare }),
      });
    }

    const plausibleSrc = tags.plausible?.src?.trim();
    const plausibleDomain = tags.plausible?.domain?.trim();
    if (plausibleSrc) {
      w.plausible = w.plausible || function () {
        (w.plausible!.q = w.plausible!.q || []).push(arguments);
      };
      appendScript(plausibleSrc, plausibleDomain ? { "data-domain": plausibleDomain } : {});
    }
  }, [tags]);

  return null;
}
