import type { Metadata } from "next";
import { siteConfig, findRoute, isPreviewDeployment } from "@/lib/site-config";
import { loadPageContent } from "@/lib/content-loader";
import { PageRenderer } from "@/components/PageRenderer";

const homeRoute = findRoute("/") ?? siteConfig.routes[0];

// SERP-bounded home description (157 characters). The content file's sits over
// the 155-character SERP bound, so this states the same facts (free, in the
// browser, no signup, on the visitor's own device, nothing uploaded) in fewer
// characters rather than dropping the privacy clause visitors search for.
const HOME_DESCRIPTION =
  "Remove vocals from a song and download the instrumental free, right in your browser. No signup. The free split runs on your own device — nothing is uploaded.";

export async function generateMetadata(): Promise<Metadata> {
  const content = await loadPageContent(homeRoute.contentKey, homeRoute);
  return {
    // The same chain PageRenderer uses for pageTitle/pageDescription.
    title: content.title || homeRoute.title || content.h1,
    description: HOME_DESCRIPTION,
    robots: isPreviewDeployment()
      ? { index: false, follow: false }
      : { index: homeRoute.index, follow: true },
  };
}

export default async function HomePage() {
  const content = await loadPageContent(homeRoute.contentKey, homeRoute);
  return <PageRenderer route={homeRoute} content={content} config={siteConfig} />;
}
