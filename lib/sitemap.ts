// The site's sitemap paths: every public page the static export ships, in
// the site's own order. A new page lands here when its route goes live, so
// the emitted sitemap lists it alongside the rest — the newest tool page
// sits with the tool pages it extends.

import type { MetadataRoute } from "next";

import { absoluteSiteUrl } from "./site-config";

export const sitemapPaths: string[] = [
  "/",
  "/vocal-remover/",
  "/stem-splitter/",
  "/acapella-extractor/",
  "/karaoke-version-maker/",
  "/make-instrumental-from-song/",
  "/remove-vocals-from-song/",
  "/remove-vocals/",
  "/how-vocal-separation-works/",
  "/pricing/",
  "/about/",
  "/contact/",
  "/cookie-policy/",
  "/cookies/",
  "/privacy/",
  "/refund-policy/",
  "/refund/",
  "/terms/",
];

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapPaths.map((path) => ({
    url: absoluteSiteUrl(path),
    changeFrequency: "monthly",
    priority: path === "/" ? 1 : 0.6,
  }));
}
