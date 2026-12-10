"use client";

// The owner's measurement tags, installed on the production build only.
//
// Every id and address comes from lib/site-config.json (`siteConfig.analyticsTags`),
// which Shipsite keeps current from the owner's settings, so an id change
// needs no code here. A preview build (NEXT_PUBLIC_BUILD_ENV !== "production")
// loads nothing at all, so the preview's own numbers stay clean.
//
// This component renders nothing: it appends the vendors' loader scripts to
// document.head after mount, and writes each vendor's bootstrap as ordinary
// code (never as injected script text). The only addresses in this file are
// the vendors' own loaders:
//   https://www.googletagmanager.com/gtag/js  (GA4)
//   https://www.googletagmanager.com/gtm.js   (Google Tag Manager)
//   https://www.clarity.ms/tag                (Microsoft Clarity)
//   https://static.cloudflareinsights.com/beacon.min.js (Cloudflare Web Analytics)
//   analyticsTags.plausible.src               (Plausible, read from the config)
// The production CSP allows their hosts (worker.mjs; scripts/csp-script-hosts.mjs).

import { useEffect } from "react";
import { siteConfig } from "../../lib/site-config";

// The minimal shapes the vendors attach to window; declared structurally so
// this file needs no vendor SDK. (`gtag` and `clarity` are already the shapes
// the site's event helper calls, so only the loader's queue matters here.)
type TagFunction = (...args: unknown[]) => void;

export default function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;

    const tags = siteConfig.analyticsTags ?? {};
    const vendor = window as unknown as Record<string, unknown>;

    // GA4 — the dataLayer queue and gtag() shim first, then gtag.js.
    const ga4 = tags.ga4?.trim();
    if (ga4) {
      vendor.dataLayer = (vendor.dataLayer as unknown[]) || [];
      const gtag: TagFunction = function () {
        // gtag.js reads the arguments object itself; an array is ignored.
        (vendor.dataLayer as unknown[]).push(arguments);
      };
      vendor.gtag = gtag;
      gtag("js", new Date());
      gtag("config", ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${ga4}`);
    }

    // Google Tag Manager — the gtm.start event on the shared dataLayer, then gtm.js.
    const gtm = tags.gtm?.trim();
    if (gtm) {
      vendor.dataLayer = (vendor.dataLayer as unknown[]) || [];
      (vendor.dataLayer as unknown[]).push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${gtm}`);
    }

    // Microsoft Clarity — the queue shim first, then the tag loader.
    const clarity = tags.clarity?.trim();
    if (clarity) {
      if (!vendor.clarity) {
        const stub = function (this: unknown) {
          const queued = stub as unknown as { q?: unknown[] };
          queued.q = queued.q || [];
          queued.q.push(arguments);
        };
        vendor.clarity = stub;
      }
      appendScript(`https://www.clarity.ms/tag/${clarity}`);
    }

    // Cloudflare Web Analytics — the beacon reads its token from data-cf-beacon.
    const cloudflare = tags.cloudflare?.trim();
    if (cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: cloudflare }),
      });
    }

    // Plausible — the address is the config's own (../plausible.src), never written here.
    const plausibleSrc = tags.plausible?.src?.trim();
    if (plausibleSrc) {
      const attributes: Record<string, string> = {};
      const domain = tags.plausible?.domain?.trim();
      if (domain) attributes["data-domain"] = domain;
      appendScript(plausibleSrc, attributes);
    }
  }, []);

  return null;
}

/** Appends one loader script to the head, with the attributes the vendor needs. */
function appendScript(src: string, attributes?: Record<string, string>): void {
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  if (attributes) {
    for (const [name, value] of Object.entries(attributes)) {
      script.setAttribute(name, value);
    }
  }
  document.head.appendChild(script);
}
