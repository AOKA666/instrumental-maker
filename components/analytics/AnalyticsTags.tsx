"use client";

// The owner's analytics tags (.shipsite/plan/owner-accounts.md, Analytics),
// loaded on the production build only. Every id comes from
// lib/site-config.json's analyticsTags — Shipsite keeps that file current
// from the owner's settings, so an id change never needs a code change.
//
// The component renders nothing: its effect appends each vendor's tag to
// document.head when (and only when) the build was made with
// NEXT_PUBLIC_BUILD_ENV=production, so the preview and any local build never
// report to the owner's analytics. Each tag loads only when its key is in the
// config. Every address named here belongs to one of the four vendors:
// GA4's gtag.js, Microsoft Clarity, Cloudflare Web Analytics' beacon, and the
// Plausible script whose src the config itself carries (never written here).

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";

type ClarityBootstrap = ((...args: unknown[]) => void) & { q?: unknown[] };

type TagWindow = {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: ClarityBootstrap;
};

function appendTag(src: string, attrs: Record<string, string>): void {
  const tag = document.createElement("script");
  tag.src = src;
  tag.async = true;
  for (const [name, value] of Object.entries(attrs)) tag.setAttribute(name, value);
  document.head.appendChild(tag);
}

export function AnalyticsTags() {
  useEffect(() => {
    // A preview (and any build without the production marker) loads none.
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = siteConfig.analyticsTags;
    if (!tags) return;
    const w = window as TagWindow;

    // GA4: the dataLayer and the gtag queue function as ordinary code, the
    // js and config calls, then the gtag.js script itself.
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      const gtag = (...args: unknown[]): void => {
        w.dataLayer?.push(args);
      };
      w.gtag = gtag;
      gtag("js", new Date());
      gtag("config", tags.ga4);
      appendTag(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(tags.ga4)}`, {});
    }

    // Microsoft Clarity: the queueing bootstrap, then the tag, which replaces
    // this function and drains its q.
    if (tags.clarity) {
      if (!w.clarity) {
        const clarity: ClarityBootstrap = (...args) => {
          (clarity.q = clarity.q || []).push(args);
        };
        w.clarity = clarity;
      }
      appendTag(`https://www.clarity.ms/tag/${encodeURIComponent(tags.clarity)}`, {});
    }

    // Cloudflare Web Analytics: the beacon carries the token in
    // data-cf-beacon.
    if (tags.cloudflare) {
      appendTag("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    // Plausible: the script src from the config with the site's domain.
    const plausible = tags.plausible;
    if (plausible?.src && plausible.domain) {
      appendTag(plausible.src, { "data-domain": plausible.domain });
    }
  }, []);

  return null;
}
