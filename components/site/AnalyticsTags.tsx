"use client";

// The owner's measurement tags, mounted once from the root layout. Renders
// nothing: on the production build a useEffect reads analyticsTags from
// lib/site-config.json (Shipsite keeps that current from the owner's settings,
// so an id change needs no code here) and appends each vendor's loader to
// document.head. A preview build loads no tag at all.
//
// Every URL in this file is one of the analytics vendors' own loaders below.

import { useEffect } from "react";
import { siteConfig, isPreviewDeployment } from "@/lib/site-config";

type Tags = {
  ga4?: string;
  gtm?: string;
  clarity?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

function loadScript(src: string, attrs?: Record<string, string>) {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      script.setAttribute(name, value);
    }
  }
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    if (isPreviewDeployment()) return;
    const tags: Tags = (siteConfig as { analyticsTags?: Tags }).analyticsTags ?? {};

    // Google Analytics 4: gtag bootstrap as ordinary code, then the loader.
    if (tags.ga4) {
      const w = window as unknown as {
        dataLayer?: unknown[];
        gtag?: (...args: unknown[]) => void;
      };
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag(...args: unknown[]) {
        w.dataLayer!.push(args);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      loadScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }

    // Microsoft Clarity.
    if (tags.clarity) {
      const w = window as unknown as {
        clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
      };
      w.clarity =
        w.clarity ||
        function clarity(...args: unknown[]) {
          (w.clarity!.q = w.clarity!.q || []).push(args);
        };
      loadScript(`https://www.clarity.ms/tag/${tags.clarity}`);
    }

    // Google Tag Manager: dataLayer's gtm.start event, then the container.
    if (tags.gtm) {
      const w = window as unknown as { dataLayer?: Record<string, unknown>[] };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      loadScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }

    // Cloudflare Web Analytics: the beacon with its token attribute.
    if (tags.cloudflare) {
      loadScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    // Plausible: the src and domain come from the config, never written here.
    if (tags.plausible?.src) {
      loadScript(tags.plausible.src, {
        "data-domain": tags.plausible.domain ?? "",
      });
    }
  }, []);

  return null;
}
