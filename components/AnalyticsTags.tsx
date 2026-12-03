"use client";

// The owner's analytics tags, loaded from lib/site-config.json (key
// analyticsTags — Shipsite keeps that object current from the owner's
// settings, so no id is hard-coded here and a later id change needs no code
// change). Renders nothing: in an effect, on the production build only
// (never on a preview), it appends each vendor's tag to document.head. Each
// vendor's bootstrap is written as ordinary code below, never as script
// text. Every address named in this file is one of the vendors' own tag
// endpoints; the Plausible script's address comes from the config.

import { useEffect } from "react";
import { isPreviewDeployment, siteConfig } from "@/lib/site-config";

type GtagWindow = {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
};

type ClarityQueue = ((...args: unknown[]) => void) & { q?: unknown[] };

type AnalyticsWindow = GtagWindow & { clarity?: ClarityQueue };

function appendScript(src: string, attributes: Record<string, string> = {}, defer = false): void {
  const script = document.createElement("script");
  script.src = src;
  if (defer) script.defer = true;
  else script.async = true;
  for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value);
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    if (isPreviewDeployment()) return;
    const tags = siteConfig.analyticsTags ?? {};
    const w = window as unknown as AnalyticsWindow;

    // Google Analytics 4 (gtag.js): queue bootstrap first, then the loader
    // carrying the measurement id in its URL.
    const ga4 = tags.ga4;
    if (typeof ga4 === "string" && ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function () {
        w.dataLayer?.push(arguments);
      };
      w.gtag("js", new Date());
      w.gtag("config", ga4);
      appendScript("https://www.googletagmanager.com/gtag/js?id=" + ga4);
    }

    // Microsoft Clarity: queue bootstrap, then the tag loader.
    const clarity = tags.clarity;
    if (typeof clarity === "string" && clarity) {
      w.clarity = w.clarity || function () {
        const queue = w.clarity as ClarityQueue;
        queue.q = queue.q || [];
        queue.q.push(arguments);
      };
      appendScript("https://www.clarity.ms/tag/" + clarity);
    }

    // Cloudflare Web Analytics beacon: token as its JSON attribute.
    if (typeof tags.cloudflare === "string" && tags.cloudflare) {
      appendScript(
        "https://static.cloudflareinsights.com/beacon.min.js",
        { "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }) },
        true,
      );
    }

    // Plausible: script address and site domain both read from the config.
    const plausible = tags.plausible;
    if (plausible && typeof plausible.src === "string" && plausible.src) {
      const attributes: Record<string, string> = {};
      if (typeof plausible.domain === "string" && plausible.domain) {
        attributes["data-domain"] = plausible.domain;
      }
      appendScript(plausible.src, attributes, true);
    }
  }, []);

  return null;
}
